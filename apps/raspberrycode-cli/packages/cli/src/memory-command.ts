import { basename, join } from "node:path";

import { createConfig, resolvePath } from "@raspberrycode/adapters/config";
import { createNodeFileSystemAdapter } from "@raspberrycode/adapters/fs";
import type { FileSystemPort } from "@raspberrycode/contracts";
import {
  deleteGlobalMemory,
  getGlobalMemoryStatus,
  listGlobalMemories,
  readGlobalMemory,
  verifyGlobalMemory,
} from "@raspberrycode/core";
import type { GlobalOptions, RunContext } from "@raspberrycode/shared-types";

const MEMORY_COMMAND_USAGE =
  "Usage: raspberrycode memory [list|show <name>|delete <name>|verify <name>|status]";

/** 测试注入点；生产路径仍从 CLI config 与 Node 文件系统解析。 */
export interface MemoryCommandDeps {
  fileSystem?: FileSystemPort;
  cliStorageRoot?: string;
  enabled?: boolean;
}

export async function runMemoryCommand(
  ctx: RunContext,
  options: GlobalOptions,
  args: string[],
  deps: MemoryCommandDeps = {},
): Promise<number> {
  const [subcommand = "list", ...rest] = args;
  const fileSystem = deps.fileSystem ?? createNodeFileSystemAdapter();
  const config = createConfig();
  const storageRoot = resolvePath(config.config.storage.dir);
  const cliStorageRoot =
    deps.cliStorageRoot ??
    (basename(storageRoot) === "cli" ? storageRoot : join(storageRoot, "cli"));
  const enabled = deps.enabled ?? config.config.memory.global.enabled === true;

  switch (subcommand) {
    case "list": {
      if (rest.length > 0) return failUsage(ctx);
      const memories = await listGlobalMemories({ fileSystem, cliStorageRoot });
      ctx.stdout.write(
        options.json
          ? `${JSON.stringify(memories, null, 2)}\n`
          : formatMemoryList(memories),
      );
      return 0;
    }
    case "show": {
      if (rest.length !== 1) return failUsage(ctx);
      const memory = await readGlobalMemory({
        fileSystem,
        cliStorageRoot,
        name: rest[0]!,
      });
      if (!memory) {
        ctx.stderr.write(`Global memory not found: ${rest[0]}\n`);
        return 1;
      }
      ctx.stdout.write(
        options.json
          ? `${JSON.stringify(memory, null, 2)}\n`
          : memory.content,
      );
      return 0;
    }
    case "delete": {
      if (rest.length !== 1) return failUsage(ctx);
      const deleted = await deleteGlobalMemory({
        fileSystem,
        cliStorageRoot,
        name: rest[0]!,
      });
      if (!deleted) {
        ctx.stderr.write(`Global memory not found: ${rest[0]}\n`);
        return 1;
      }
      ctx.stdout.write(`Deleted global memory: ${rest[0]}\n`);
      return 0;
    }
    case "verify": {
      if (rest.length !== 1) return failUsage(ctx);
      const verified = await verifyGlobalMemory({
        fileSystem,
        cliStorageRoot,
        name: rest[0]!,
      });
      if (!verified) {
        ctx.stderr.write(`Global memory not found: ${rest[0]}\n`);
        return 1;
      }
      ctx.stdout.write(`Verified global memory: ${rest[0]}\n`);
      return 0;
    }
    case "status": {
      if (rest.length > 0) return failUsage(ctx);
      const status = await getGlobalMemoryStatus({ fileSystem, cliStorageRoot, enabled });
      ctx.stdout.write(
        options.json
          ? `${JSON.stringify(status, null, 2)}\n`
          : [
              `Global Memory: ${status.enabled ? "enabled" : "disabled"}`,
              `Root: ${status.rootDir}`,
              `Facts: ${status.count} (stale: ${status.staleCount})`,
              `Candidates: ${status.candidateCount}`,
              `Rejected: ${status.rejectedCount}`,
              "",
            ].join("\n"),
      );
      return 0;
    }
    default:
      ctx.stderr.write(`Unknown memory command: ${subcommand}\n${MEMORY_COMMAND_USAGE}\n`);
      return 1;
  }
}

function failUsage(ctx: RunContext): number {
  ctx.stderr.write(`${MEMORY_COMMAND_USAGE}\n`);
  return 1;
}

function formatMemoryList(
  memories: Awaited<ReturnType<typeof listGlobalMemories>>,
): string {
  if (memories.length === 0) return "No global memories.\n";
  return `${memories
    .map((memory) => {
      const flags = [
        memory.type,
        memory.explicit ? "explicit" : undefined,
        memory.stale ? "stale" : undefined,
      ]
        .filter(Boolean)
        .join(", ");
      return `${memory.name}\t[${flags}]\t${memory.description}`;
    })
    .join("\n")}\n`;
}
